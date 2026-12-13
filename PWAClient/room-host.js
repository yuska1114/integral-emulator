// SPDX-License-Identifier: GPL-3.0-or-later
// Fixed Host: core, transport/media and the existing terminal/pair-commit contract.
import {RoomHostRuntime} from './host-runtime.js';
import {RoomHostEncoder} from './room-host-media.js';
import {BUILD,PROTOCOL,SCOPE,TYPES,RelayStream,frame,view,nowUS,hex,validateManifest,encodeADPCM} from './room-protocol.js';
import {decode,encode,digest,inspectROM,gbRuntimeOptions} from './storage.js';
import {submitReceipt,retryableFinish} from './room-finalize.js';

export async function validateSnapshots(snapshot,session){
  const m=session.manifest,saves=[];
  try{
    if(!snapshot||snapshot.manifest_digest!==session.manifest_digest||snapshot.save_policy!==m.save_policy)throw new Error('SAV snapshotの契約が一致しません。');
    for(const role of ['host','remote']){
      const s=snapshot[role];
      if(!s||s.revision!==m[role+'_base_revision']||s.game_type!==m[role+'_game_type']||typeof s.save_data!=='string'||s.save_data.length>2796204||!/^[a-f0-9]{64}$/.test(s.sha256))throw new Error('SAV snapshotのrevision・ROM情報が一致しません。');
      const data=decode(s.save_data);s.save_data='';saves.push(data);
      if(data.length>2097152||await digest(data)!==s.sha256)throw new Error('SAV snapshotのSHA-256が一致しません。');
    }
    return saves;
  }catch(error){saves.forEach(s=>s.fill(0));throw error;}
  finally{if(snapshot)for(const role of ['host','remote'])if(snapshot[role])snapshot[role].save_data='';}
}

export class RoomHost {
  constructor(server,userID,media,keys,onStatus,resolveROM,options={}){
    Object.assign(this,{server,userID,media,keys,onStatus,resolveROM});this.runtime=new RoomHostRuntime();this.options=gbRuntimeOptions(options);
    this.encoder=new RoomHostEncoder((...args)=>this.send(...args),error=>this.fail(error));
    this.sequence=0;this.remoteButtons=0;this.closed=false;this.metrics={frames:0,acks:0,pongs:0,reconnects:0,maxStepMs:0,sendDrops:0,remoteNonNeutralFrames:0};
  }
  path(suffix){return `/gb-runtime-fixed-host-sessions/${encodeURIComponent(this.session.id)}/${suffix}`;}
  async manifest(id){const s=(await this.server.request('GET',`/gb-runtime-fixed-host-sessions/${encodeURIComponent(id)}/manifest`)).gb_runtime_fixed_host_session;await validateManifest(s,this.userID,'host');if(this.session&&s.manifest_digest!==this.session.manifest_digest)throw new Error('Hostのmanifestが変わりました。');return s;}
  async start(id,gatewayURL){
    let roms=[],saves=[];
    try{
      this.session=await this.manifest(id);
      // Reloading a Host page cannot reconstruct the peer's running core.
      if(!['PREFLIGHT','READY'].includes(this.session.state))throw new Error('Hostの実行状態は失われています。ROOMを退出して作り直してください。');
      await this.encoder.prepare();
      const m=this.session.manifest,available=[];
      for(const role of ['host','remote']){
        if(this.closed)return;
        const local=await this.resolveROM(m,role);roms.push(local.data);
        const metadata=await inspectROM(new File([local.data],local.filename));
        try{if(local.game_type!==m[role+'_game_type']||local.platform!==m[role+'_platform']||local.rom_header_title!==m[role+'_rom_header_title']||metadata.sha256!==local.sha256||metadata.rom_header_title.toUpperCase().replace(/\s+/g,' ')!==m[role+'_rom_header_title'])throw new Error('HostのROMが登録情報と一致しません。');}
        finally{metadata.data.fill(0);}
        available.push({game_type:local.game_type,platform:local.platform,rom_header_title:local.rom_header_title});
      }
      const url=new URL(gatewayURL,location.href);
      if(url.origin!==location.origin||url.search||url.hash||url.username||url.password||!(url.protocol==='https:'||url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))throw new Error('Gatewayは同じサイトのHTTPS固定パスに設定してください。');
      this.gateway=url;
      const response=await fetch(url.href+'/config',{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)});
      if(!response.ok)throw new Error('ROOM Gatewayが設定されていません。');this.pin=await response.json();
      if(!this.pin.supported_roles?.includes('host'))throw new Error('GatewayがHost接続に対応していません。');
      const preflight=(await this.server.request('POST',this.path('preflight'),{manifest_digest:this.session.manifest_digest,protocol_id:PROTOCOL,runtime_build_id:BUILD,available_roms:available})).gb_runtime_fixed_host_session;
      await validateManifest(preflight,this.userID,'host');if(preflight.manifest_digest!==this.session.manifest_digest)throw new Error('preflightでmanifestが変わりました。');this.session=preflight;this.onStatus('Remoteの準備を待っています。');
      for(let i=0;this.session.state==='PREFLIGHT'&&i<45&&!this.closed;i++){await new Promise(r=>setTimeout(r,1000));this.session=await this.manifest(id);}
      if(this.closed)return;if(!['READY','WAITING_PEER'].includes(this.session.state))throw new Error(`Hostを開始できません（${this.session.state}）。`);
      this.lock=(await this.server.request('GET','/game/status')).game_session;
      const lock=this.lock;
      if(!lock?.is_owner_auth_session||lock.link_session_id!==id||lock.game_run_id!==id||!lock.game_session_id||!Number.isSafeInteger(lock.fencing_token)||lock.fencing_token<1||!lock.save_bindings?.some(b=>b.save_id===m.host_save_id&&b.revision===m.host_base_revision))throw new Error('HostのGame Session Lockが一致しません。');
      saves=await validateSnapshots((await this.server.request('GET',this.path('runtime-snapshots'))).runtime_snapshots,this.session);
      if(this.closed)return;
      await this.server.synchronizeClock();
      await this.runtime.start({roms,saves,rtcTargetUnix:Math.floor(this.server.clock.nowUS()/1000000),irOffDelayTicks:this.options.irOffDelayTicks,sgbDisabled:!this.options.sgbEnabled});
      if(this.closed){await this.runtime.close();return;}
      this.coreReady=true;await this.connect(false);
    }catch(error){
      if(error.code===-11&&this.session)await this.server.request('POST',this.path('blocked'),{reason:'rtc_save_required'}).catch(()=>{});
      this.fail(error);throw error;
    }finally{for(const data of [...roms,...saves])try{data.fill(0);}catch{} }
  }
  connect(resume){if(this.connectFlight)return this.connectFlight;this.connectFlight=this.openTransport(resume).finally(()=>{this.connectFlight=null;});return this.connectFlight;}
  async openTransport(resume){
    if(this.closed||!this.coreReady)return;
    const old=this.ws;this.ws=null;old?.close();this.pause();this.sequence=0;this.audioSequence=0;this.videoSequence=0;
    const result=await this.server.request('POST',this.path('relay-ticket'),resume?{resume:true}:{});
    if(this.closed)return;await validateManifest(result.gb_runtime_fixed_host_session,this.userID,'host');
    if(result.gb_runtime_fixed_host_session.manifest_digest!==this.session.manifest_digest)throw new Error('再接続でmanifestが変わりました。');
    const c=result.connection,m=this.session.manifest;
    if(c.role!=='host'||c.scope!==SCOPE||!['tls','plain'].includes(c.relay_transport)||c.relay_host!==this.pin.relay_host||c.relay_port!==this.pin.relay_port||c.relay_transport!==this.pin.relay_transport||c.runtime_config?.save_policy!==m.save_policy||c.runtime_config?.requested_mode!==m.requested_mode)throw new Error('HostのRelay接続先・transport・契約が一致しません。');
    if(!/^[A-Za-z0-9_-]{24,256}$/.test(c.ticket)||!/^[A-Za-z0-9_-]{1,128}$/.test(this.session.id))throw new Error('Relayチケット形式が不正です。');
    const url=new URL(this.gateway);url.protocol=url.protocol==='https:'?'wss:':'ws:';
    const ws=this.ws=new WebSocket(url);ws.binaryType='arraybuffer';
    const stream=new RelayStream(this.session.id,()=>{if(this.ws===ws&&!this.closed)this.resume();},(...args)=>this.receive(...args),'host');
    ws.onopen=()=>{ws.send(new TextEncoder().encode(`N64RUNTIME1 ${this.session.id} host ${SCOPE} ${c.ticket}\n`));};
    ws.onmessage=event=>{if(this.ws!==ws||this.closed)return;try{if(!(event.data instanceof ArrayBuffer))throw new Error('Relayからバイナリー以外を受信しました。');stream.feed(new Uint8Array(event.data));}catch(error){this.fail(error);}};
    ws.onerror=()=>{};
    ws.onclose=()=>{if(this.ws===ws&&!this.closed){if(this.terminal){if(!this.terminalAcknowledged)this.rejectTerminal?.(new Error('終了ACKの前に切断しました。SAVは更新しません。'));}else this.disconnected();}};
    this.onStatus('Relayに接続しています。');
  }
  send(type,payload,flags=0){
    if(this.closed||!(this.running||this.finishing)||this.ws?.readyState!==WebSocket.OPEN)return false;
    if(this.ws.bufferedAmount+payload.length+16>131072||type===TYPES.CONFIG&&this.ws.bufferedAmount>65536){this.metrics.sendDrops++;if(this.ws.bufferedAmount>262144)this.ws.close();return false;}
    // Desktop's jitter buffer expects contiguous AUDIO sequence numbers.
    // CONFIG/VIDEO share a separate channel; controls cannot create audio gaps.
    const channel=type===TYPES.AUDIO?'audioSequence':[TYPES.CONFIG,TYPES.VIDEO].includes(type)?'videoSequence':'sequence';
    this[channel]=((this[channel]+1)>>>0)||1;const bytes=frame(type,this[channel],payload,flags);
    for(let pos=0;pos<bytes.length;pos+=65536)this.ws.send(bytes.subarray(pos,pos+65536));return this[channel];
  }
  receive(type,flags,sequence,payload){
    const v=view(payload);
    if(type===TYPES.TERMINAL_ACK){if(!this.terminal||hex(payload)!==this.terminal)throw new Error('終了ACKがHostの終了結果と一致しません。');this.terminalAcknowledged=true;this.resolveTerminal?.();}
    else if(type===TYPES.INPUT){const buttons=v.getBigUint64(0),sent=v.getBigUint64(8);if(buttons>255n||!sequence||!sent)throw new Error('Remote入力が不正です。');if(this.running){this.remoteButtons=Number(buttons);this.inputAt=performance.now();this.pendingInput={sequence,sent};}}
    else if(type===TYPES.PING){if(!v.getBigUint64(0))throw new Error('PINGが不正です。');if(this.send(TYPES.PONG,payload))this.metrics.pongs++;}
    else if(type===TYPES.STATE){const state=v.getUint32(0),remaining=v.getUint32(4);if(![1,2,3].includes(state))throw new Error('セッション状態が不正です。');if(this.terminal){if(!this.terminalAcknowledged&&state!==2)this.rejectTerminal?.(new Error('終了確認中に相手が切断しました。SAVは更新しません。'));return;}if(state===1){this.pause();if(!this.recoveryDeadline)this.recoveryDeadline=performance.now()+Math.min(25000,remaining);this.onStatus('Remoteの再接続を待っています。');this.armDeadline();}else if(state===2){if(!document.hidden)this.resume();}else this.fail(new Error('ROOMが終了しました。SAVは更新しません。'));}
    else throw new Error('Hostが受信する制御フレームではありません。');
  }
  pause(){this.running=false;clearTimeout(this.tick);this.tick=0;this.remoteButtons=0;this.pendingInput=null;this.media.clearAudio();this.encoder.close();}
  resume(){
    if(this.closed||this.terminal||this.finishing||document.hidden||!this.coreReady||this.running)return;
    if(this.resuming){this.resumeRequested=true;return;}
    this.resuming=true;
    const ws=this.ws;
    void this.server.synchronizeClock().then(()=>{
      if(this.ws===ws)this.resumeSynchronized();
    }).catch(error=>this.fail(error)).finally(()=>{this.resuming=false;if(this.resumeRequested){this.resumeRequested=false;this.resume();}});
  }
  resumeSynchronized(){
    if(this.closed||this.terminal||this.finishing||document.hidden||!this.coreReady||this.running)return;
    if(this.metrics.frames>0)this.metrics.reconnects++;
    clearTimeout(this.deadlineTimer);this.recoveryDeadline=0;this.pause();this.encoder.reset();this.running=true;this.nextFrame=performance.now();this.onStatus('接続中');this.schedule();
  }
  schedule(){if(this.running&&!this.stepping){clearTimeout(this.tick);this.tick=setTimeout(()=>void this.step(),Math.max(0,this.nextFrame-performance.now()));}}
  async step(){
    if(!this.running||this.closed||this.stepping)return;this.stepping=true;
    const ws=this.ws,epoch=this.encoder.epoch,ack=this.pendingInput;this.pendingInput=null;
    try{
      const started=performance.now();const buttons=performance.now()-this.inputAt>500?0:this.remoteButtons;
      const output=await this.runtime.step(document.hidden?0:this.keys()&255,buttons,Math.floor(this.server.clock.nowUS()/1000000));
      if(this.closed||!this.running||this.ws!==ws||this.encoder.epoch!==epoch)return;
      this.metrics.maxStepMs=Math.max(this.metrics.maxStepMs,performance.now()-started);this.metrics.frames=output.frame;this.metrics.lastRemoteButtons=buttons;if(buttons)this.metrics.remoteNonNeutralFrames++;
      // Supply audio before display/encode. No VSync or encoder.flush in core pacing.
      this.media.playPCM(output.audio[0],output.sampleRate);
      const timestamp=nowUS();if(output.audio[1].length)this.send(TYPES.AUDIO,encodeADPCM(output.audio[1],output.sampleRate,timestamp));
      if(ack){const payload=new Uint8Array(24),v=view(payload);v.setUint32(0,ack.sequence);v.setBigUint64(8,ack.sent);v.setBigUint64(16,BigInt(output.frame));if(this.send(TYPES.ACK,payload))this.metrics.acks++;}
      const screen=output.screens[0];if(!screen.suppressed){if(this.media.canvas.width!==screen.width||this.media.canvas.height!==screen.height){this.media.canvas.width=screen.width;this.media.canvas.height=screen.height;this.media.onGeometry();}this.media.context.putImageData(new ImageData(new Uint8ClampedArray(screen.pixels.buffer),screen.width,screen.height),0,0);this.media.metrics.drawn++;}
      if(output.frame%2===0)this.encoder.submit(output.screens[1],timestamp);
      this.nextFrame+=output.frameMs;if(performance.now()-this.nextFrame>250)this.nextFrame=performance.now();
    }catch(error){this.fail(error);}finally{this.stepping=false;this.schedule();}
  }
  armDeadline(){clearTimeout(this.deadlineTimer);this.deadlineTimer=setTimeout(()=>{if(this.recoveryDeadline)this.fail(new Error('ROOMの復旧期限を過ぎました。SAVは更新しません。'));},Math.max(1,this.recoveryDeadline-performance.now()));}
  disconnected(){
    this.pause();if(!this.recoveryDeadline)this.recoveryDeadline=performance.now()+25000;this.armDeadline();
    this.onStatus('一時切断しました。同じHostの状態で再接続します。');
    if(this.retrying||document.hidden)return;this.retrying=true;
    void(async()=>{try{for(let i=0;i<5&&!this.closed&&!this.running&&performance.now()<this.recoveryDeadline;i++){
      await new Promise(r=>setTimeout(r,2500));if(document.hidden||this.closed)return;
      try{await this.connect(true);await new Promise(r=>setTimeout(r,1000));}catch(error){if(error.status===401){this.fail(error);return;}this.onStatus(error.message);}
    }}finally{this.retrying=false;}})();
  }
  finish(){if(this.finishFlight)return this.finishFlight;this.finishFlight=this.finishSession().finally(()=>{this.finishFlight=null;});return this.finishFlight;}
  async finishSession(){
    if(this.closed||(!this.running&&!this.terminalAcknowledged))throw new Error('両者が接続中のときに終了してください。');
    this.finishing=true;this.pause();clearTimeout(this.deadlineTimer);
    try{
      // Drain the single in-flight step before capturing both final states.
      while(this.stepping)await new Promise(r=>setTimeout(r,1));
      if(!this.finishResult){
        this.finishResult=await this.runtime.finish(Math.floor(this.server.clock.nowUS()/1000000));this.coreReady=false;
        const {report:r,candidates:c}=this.finishResult;
        if(!Number.isSafeInteger(r.frame)||r.frame<1||!/^[a-f0-9]{64}$/.test(r.terminalDigest)||r.terminalDigest==='0'.repeat(64)||c.length!==2)throw new Error('Hostの終了候補が不正です。');
        for(let i=0;i<2;i++)if(!(c[i] instanceof Uint8Array)||(this.session.manifest.save_policy==='commit_pair'&&!c[i].length)||c[i].length>2097152||c[i].length!==r.saveSizes[i]||await digest(c[i])!==r.saveHashes[i])throw new Error('終了SAVのサイズ・SHA-256が一致しません。');
        const payload=new Uint8Array(40);view(payload).setBigUint64(0,BigInt(r.frame));payload.set(Uint8Array.from(r.terminalDigest.match(/../g),s=>parseInt(s,16)),8);this.terminal=hex(payload);
        this.onStatus('相手の終了結果を確認しています。');
        await new Promise((resolve,reject)=>{
          this.resolveTerminal=resolve;this.rejectTerminal=reject;
          this.terminalTimer=setTimeout(()=>reject(new Error('終了ACKの期限を過ぎました。SAVは更新しません。')),5000);
          if(!this.send(TYPES.TERMINAL,payload))reject(new Error('終了結果を送信できません。SAVは更新しません。'));
        });
      }
      if(!this.terminalAcknowledged)throw new Error('相手の終了ACKがありません。');
      if(this.closed)throw new Error('終了確認が中断されました。');
      const r=this.finishResult.report,m=this.session.manifest;
      if(m.save_policy==='commit_pair'){
        this.onStatus('両方のSAVの確定を確認しています。');
        const body={terminal_digest:r.terminalDigest,final_frame:r.frame,host_candidate:encode(this.finishResult.candidates[0]),remote_candidate:encode(this.finishResult.candidates[1]),game_session_id:this.lock.game_session_id,fencing_token:this.lock.fencing_token};
        this.finishSubmitted=true;
        try{await submitReceipt(this.server,this.path('host-finish'),body,()=>this.manifest(this.session.id));}
        finally{body.host_candidate='';body.remote_candidate='';}
        this.onStatus('Trade完了：両方のSAVが確定しました。');
      }else{
        // Close only after the matching wire ACK. Battle never uploads candidates.
        this.ws?.close();
        await this.server.request('POST','/game/stop',{game_session_id:this.lock.game_session_id,fencing_token:this.lock.fencing_token});
        this.onStatus('Battleが終了しました。SAVは更新しません。');
      }
      this.stopTransport();
    }catch(error){
      if(this.finishSubmitted&&!this.closed&&error.status!==401&&(!error.status||retryableFinish(error))){this.ws?.close();error=new Error('Tradeの確定を確認できません。FINISH ROOMで終了確認を再試行してください。',{cause:error});this.onStatus(error.message,true);}
      else{this.fail(error);if(this.session&&error.status!==401)void this.server.request('POST',this.path('cancel'),{}).catch(()=>{});}
      throw error;
    }finally{clearTimeout(this.terminalTimer);this.resolveTerminal=null;this.rejectTerminal=null;this.finishing=false;}
  }
  releaseFinish(){if(this.finishResult){for(const data of this.finishResult.candidates)data.fill(0);this.finishResult=null;}}
  suspend(){if(this.closed)return;this.pause();this.ws?.close();if(this.terminal)return;if(!this.recoveryDeadline)this.recoveryDeadline=performance.now()+25000;this.armDeadline();}
  async reconnect(){if(this.terminal)return this.finish();if(!this.coreReady||this.closed)throw new Error('Hostの状態を復旧できません。ROOMを退出してください。');await this.connect(true);}
  stopTransport(){if(this.closed)return;this.closed=true;this.pause();clearTimeout(this.deadlineTimer);this.rejectTerminal?.(new Error('Hostを停止しました。'));this.ws?.close();void this.runtime.close().catch(()=>{});this.coreReady=false;this.releaseFinish();}
  fail(error){this.stopTransport();if(error.status===401&&this.onAuthError)this.onAuthError(error);else this.onStatus(error.message,true);}
  async cancel(){if(this.terminal&&!this.closed)throw new Error('終了結果の確定を先に確認してください。');const finished=Boolean(this.terminal&&this.closed);this.stopTransport();if(this.session&&!finished)await this.server.request('POST',this.path('cancel'),{});}
}
